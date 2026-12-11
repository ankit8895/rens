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
import {
  getDeliveryOutcome,
  getEventContent,
  getEventDeliveryState,
} from "../../src/notifications/status";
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

// A poll a little after acceptance, so DB- and app-clock skew cannot leave a
// just-accepted pair outside the due window.
const nextPoll = () => new Date(Date.now() + 60_000);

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

  it("terminates the deleted recipient's pending work without blocking other recipients", async () => {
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

    // The deleted Recipient's pending delivery is recorded terminal rather than
    // left to spin, so the event stays visible to operators and can complete
    // with a recorded failure. The survivor's delivery remains pending.
    await expect(getEventDeliveryState(sharedEventId)).resolves.toMatchObject({
      status: "pending",
      pending: 1,
      delivered: 0,
      terminal: 1,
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
    // must not rebuild the Inbox. There is nothing left to claim, so the pass
    // reports exactly that rather than merely resolving.
    await expect(processNotificationDeliveries()).resolves.toMatchObject({
      claimed: 0,
    });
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
    // the pair before the purge, or after; either way it must finish and leave
    // the identity deleted with an empty Inbox. The result is asserted, not
    // just awaited: a pass that threw would reject and fail here, and a pass
    // that claimed work after the purge did succeed in doing its job.
    const [, deletionResult] = await Promise.all([
      processNotificationDeliveries().then((result) => {
        // The pass either saw the pair before the purge (claim 1, record it
        // terminal) or after (claim 0). It must never claim it twice, and a
        // deletion is a terminal outcome, so nothing is left retrying.
        expect(result.retried).toBe(0);
        expect(result.claimed).toBeLessThanOrEqual(1);
        return result;
      }),
      deleteRecipient(parallel),
    ]);
    expect(deletionResult).toBe(true);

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

  it("serializes a publish with a concurrent deletion on the same identity", async () => {
    const interleaved = "user_test_ticket05_interleaved_20261211";
    const interleavedEventId = "evt_test_ticket05_interleaved_20261211";
    await cleanupNotificationTestData({
      recipientIds: [interleaved],
      eventIds: [interleavedEventId],
    });
    await registerRecipient(interleaved);

    // Hold the per-Recipient lock the way `deleteRecipient` does for the length
    // of its transaction, then start a publish for that identity. Publish takes
    // the same lock before it reads the registry, so it must wait here rather
    // than read the Recipient and insert work the concurrent purge would miss.
    const holder = new Client({ connectionString: process.env["DATABASE_URL"]! });
    await holder.connect();
    try {
      await holder.query("BEGIN");
      await holder.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [interleaved],
      );

      let publishDone = false;
      const publishing = publishProductEvent({
        eventId: interleavedEventId,
        eventType: "account.notice",
        schemaVersion: 1,
        recipients: [interleaved],
        title: "Interleaved",
        message: "A publish racing the deletion's lock.",
      }).then((result) => {
        publishDone = true;
        return result;
      });

      // Blocked behind the lock: it cannot have read the registry yet.
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(publishDone).toBe(false);

      // Finish the deletion under the same lock: tombstone and purge.
      await holder.query(
        'INSERT INTO "RecipientTombstone" ("id") VALUES ($1)',
        [interleaved],
      );
      await holder.query('DELETE FROM "Recipient" WHERE "id" = $1', [interleaved]);
      await holder.query("COMMIT");

      // Now the publish proceeds and sees the deletion: no Recipient, so it is
      // rejected and inserts nothing. The rejection is proof enough that no
      // delivery work exists — an accepted publish always creates one per
      // Recipient — so the test reads the outbox status rather than the table.
      await expect(publishing).resolves.toEqual({
        accepted: false,
        code: "invalid_recipient",
      });
      await expect(getEventDeliveryState(interleavedEventId)).resolves.toBeNull();
    } finally {
      await holder.end();
      await cleanupNotificationTestData({
        recipientIds: [interleaved],
        eventIds: [interleavedEventId],
      });
    }
  });

  it("completes a sole-recipient event with a terminal failure, not a silent success", async () => {
    const sole = "user_test_ticket05_sole_20261211";
    const soleEventId = "evt_test_ticket05_sole_20261211";
    await cleanupNotificationTestData({
      recipientIds: [sole],
      eventIds: [soleEventId],
    });
    await registerRecipient(sole);
    await publishProductEvent({
      eventId: soleEventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [sole],
      title: "Sole recipient",
      message: "This event's only Recipient is deleted before delivery.",
    });

    await deleteRecipient(sole);
    await processNotificationDeliveries();

    // spec.md:34 — complete only when every Recipient has a durable Notification
    // or a recorded terminal failure. Erasing the delivery row would report
    // "complete, terminal 0" with no Notification, which is neither.
    await expect(getEventDeliveryState(soleEventId)).resolves.toMatchObject({
      status: "complete",
      pending: 0,
      delivered: 0,
      terminal: 1,
    });

    // spec.md:40 — no content of a deleted account survives settlement.
    await expect(getEventContent(soleEventId)).resolves.toEqual({
      title: null,
      message: null,
    });

    await cleanupNotificationTestData({
      recipientIds: [sole],
      eventIds: [soleEventId],
    });
  });

  it("keeps content when a terminal failure is still redrivable", async () => {
    const recoverable = "user_test_ticket05_recoverable_20261211";
    const recoverableEventId = "evt_test_ticket05_recoverable_20261211";
    await cleanupNotificationTestData({
      recipientIds: [recoverable],
      eventIds: [recoverableEventId],
    });
    await registerRecipient(recoverable);

    // The recoverable pair is recorded terminal `upstream_rejected`: the
    // delivery pass makes the last transient failure terminal on its own, so
    // the test drives the real path instead of writing the row by hand.
    const upstreamRejected = "upstream_rejected";
    await publishProductEvent({
      eventId: recoverableEventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [recoverable],
      title: "Recoverable",
      message: "A live Recipient's terminal failure may be redriven.",
    });
    await expect(
      processNotificationDeliveries({
        now: nextPoll,
        deliver: async () => ({
          outcome: "terminal",
          errorCode: upstreamRejected,
        }),
      }),
    ).resolves.toMatchObject({ claimed: 1, failed: 1, retried: 0 });
    await expect(getEventDeliveryState(recoverableEventId)).resolves.toMatchObject({
      status: "complete",
      terminal: 1,
    });
    await expect(
      getDeliveryOutcome(recoverableEventId, recoverable),
    ).resolves.toEqual({ status: "terminal", errorCode: upstreamRejected });

    // Ticket 06 redrive reopens this row; its content must still be there.
    await expect(getEventContent(recoverableEventId)).resolves.toEqual({
      title: "Recoverable",
      message: "A live Recipient's terminal failure may be redriven.",
    });

    await cleanupNotificationTestData({
      recipientIds: [recoverable],
      eventIds: [recoverableEventId],
    });
  });
});
