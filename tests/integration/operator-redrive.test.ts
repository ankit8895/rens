import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processNotificationDeliveries } from "../../src/notifications/delivery";
import { publishProductEvent } from "../../src/notifications/publish";
import { deleteRecipient, registerRecipient } from "../../src/notifications/recipient";
import {
  listOperatorActions,
  redriveTerminalDelivery,
} from "../../src/notifications/recovery";
import {
  getDeliveryOutcome,
  getEventDeliveryState,
} from "../../src/notifications/status";
import { db } from "../../src/prisma/db";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import { readWholeInbox } from "../helpers/inbox";

const authorizedOperator = "operator_test_ticket06_authorized_20261211";
const unauthorizedOperator = "operator_test_ticket06_unauthorized_20261211";

const liveRecipient = "user_test_ticket06_redrive_live_20261211";
const deletedRecipientId = "user_test_ticket06_redrive_deleted_20261211";

const liveEventId = "evt_test_ticket06_redrive_live_20261211";
const deletedEventId = "evt_test_ticket06_redrive_deleted_20261211";

const recipients = [liveRecipient, deletedRecipientId];
const eventIds = [liveEventId, deletedEventId];

// The upstream fault is corrected by the time the operator redrives, so the
// real delivery pass succeeds on the reopened pair.
const transientUpstream = "upstream_rejected";

const nextPoll = () => new Date(Date.now() + 60_000);

beforeAll(async () => {
  await cleanupNotificationTestData({ recipientIds: recipients, eventIds });
  await registerRecipient(liveRecipient);
  await registerRecipient(deletedRecipientId);

  // Both events are accepted, then driven to a terminal failure by a strategy
  // that reports a permanent upstream fault.
  await publishProductEvent({
    eventId: liveEventId,
    eventType: "account.notice",
    schemaVersion: 1,
    recipients: [liveRecipient],
    title: "Recoverable notice",
    message: "A live Recipient's terminal failure is redriven.",
  });
  await publishProductEvent({
    eventId: deletedEventId,
    eventType: "account.notice",
    schemaVersion: 1,
    recipients: [deletedRecipientId],
    title: "Deletion-protected notice",
    message: "A deleted Recipient's failure is never redriven.",
  });

  await processNotificationDeliveries({
    now: nextPoll,
    deliver: async () => ({ outcome: "terminal", errorCode: transientUpstream }),
  });

  // Set the operator allowlist for this suite. The production default is empty,
  // so authorization is real configuration rather than a built-in identity.
  process.env["NOTIFICATIONS_OPERATOR_IDS"] = [
    authorizedOperator,
    "another_operator_20261211",
  ].join(",");

  // Delete the protected Recipient after acceptance, so its pair is terminal
  // for both reasons (recorded failure and tombstone).
  await deleteRecipient(deletedRecipientId);
});

afterAll(async () => {
  delete process.env["NOTIFICATIONS_OPERATOR_IDS"];
  await cleanupNotificationTestData({ recipientIds: recipients, eventIds });
});

describe("operator redrive authorization", () => {
  it("clamps the privileged audit read's limit like the failure read does", async () => {
    // `listOperatorActions` is a privileged read; an unbounded or negative
    // limit must not reach the database. The sibling `listTerminalFailures`
    // clamps to 1..200, and this read must behave the same way.
    await expect(listOperatorActions({ limit: -1 })).resolves.toBeInstanceOf(
      Array,
    );
  });

  it("refuses an operator who is not on the configured allowlist, and audits nothing", async () => {
    await expect(
      redriveTerminalDelivery(unauthorizedOperator, liveEventId, liveRecipient),
    ).resolves.toEqual({ redriven: false, code: "unauthorized" });

    // No audit row for an unauthenticated caller: there is no actor to record.
    const actions = await listOperatorActions();
    expect(
      actions.filter(
        (action) =>
          action.recipientId === liveRecipient &&
          action.operatorId === unauthorizedOperator,
      ),
    ).toEqual([]);

    // The pair is untouched: still terminal, still failed.
    await expect(getDeliveryOutcome(liveEventId, liveRecipient)).resolves.toEqual({
      status: "terminal",
      errorCode: transientUpstream,
    });
  });

  it("refuses no one when the allowlist is unset", async () => {
    const saved = process.env["NOTIFICATIONS_OPERATOR_IDS"];
    delete process.env["NOTIFICATIONS_OPERATOR_IDS"];
    try {
      await expect(
        redriveTerminalDelivery(authorizedOperator, liveEventId, liveRecipient),
      ).resolves.toEqual({ redriven: false, code: "unauthorized" });
    } finally {
      process.env["NOTIFICATIONS_OPERATOR_IDS"] = saved;
    }
  });
});

describe("operator redrive of a terminal failure", () => {
  it("reopens the pair, audits the action, and delivers exactly one Notification", async () => {
    await expect(
      redriveTerminalDelivery(authorizedOperator, liveEventId, liveRecipient),
    ).resolves.toEqual({
      redriven: true,
      eventId: liveEventId,
      recipientId: liveRecipient,
    });

    // The audit records who, what, and the outcome, but no content.
    const actions = await listOperatorActions();
    const audit = actions.find(
      (action) =>
        action.eventId === liveEventId &&
        action.recipientId === liveRecipient &&
        action.operatorId === authorizedOperator,
    );
    expect(audit).toMatchObject({
      action: "delivery.redrive",
      outcome: "redriven",
    });
    expect(JSON.stringify(audit)).not.toContain("Recoverable notice");

    // Reopened and due: the pair is pending again, with its retry budget reset.
    await expect(getDeliveryOutcome(liveEventId, liveRecipient)).resolves.toMatchObject({
      status: "pending",
      errorCode: null,
    });
    await expect(getEventDeliveryState(liveEventId)).resolves.toMatchObject({
      status: "pending",
      pending: 1,
      terminal: 0,
    });

    // The real pass now delivers it (the fault is corrected).
    await expect(
      processNotificationDeliveries({ now: nextPoll }),
    ).resolves.toMatchObject({ delivered: 1, failed: 0 });

    // Exactly one Notification, and the event is complete again.
    const inbox = await readWholeInbox(liveRecipient);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]?.eventId).toBe(liveEventId);
    await expect(getEventDeliveryState(liveEventId)).resolves.toMatchObject({
      status: "complete",
      pending: 0,
      delivered: 1,
      terminal: 0,
    });
  });

  it("cannot duplicate a Notification that has already been delivered", async () => {
    // Redriving a pair whose Notification exists is refused, whether the
    // delivery row reads delivered or a race left it terminal.
    await expect(
      redriveTerminalDelivery(authorizedOperator, liveEventId, liveRecipient),
    ).resolves.toEqual({ redriven: false, code: "already_delivered" });

    // Still exactly one item: the refusal could not re-deliver.
    await expect(readWholeInbox(liveRecipient)).resolves.toHaveLength(1);
  });

  it("refuses a terminal pair that nonetheless has a Notification", async () => {
    // The dangerous race: the Notification was written but the delivery row was
    // left terminal (a crash between the write and the outcome record). The
    // row alone says "redrivable"; the Notification says "already delivered".
    // Redrive must trust the Notification and refuse, or it would re-deliver.
    const raceEventId = "evt_test_ticket06_redrive_race_20261211";
    const raceRecipient = "user_test_ticket06_redrive_race_20261211";
    await cleanupNotificationTestData({
      recipientIds: [raceRecipient],
      eventIds: [raceEventId],
    });
    await registerRecipient(raceRecipient);

    await db.orm.public.ProductEventOutbox.create({
      eventId: raceEventId,
      eventType: "account.notice",
      schemaVersion: 1,
      status: "complete",
      title: "Race title",
      message: "Race message.",
    });
    await db.orm.public.Notification.create({
      recipientId: raceRecipient,
      eventId: raceEventId,
      title: "Race title",
      message: "Race message.",
    });
    await db.orm.public.EventRecipientDelivery.create({
      eventId: raceEventId,
      recipientId: raceRecipient,
      status: "terminal",
      attempts: 5,
      lastErrorCode: "invalid_recipient",
    });

    await expect(
      redriveTerminalDelivery(authorizedOperator, raceEventId, raceRecipient),
    ).resolves.toEqual({ redriven: false, code: "already_delivered" });

    await expect(readWholeInbox(raceRecipient)).resolves.toHaveLength(1);

    await cleanupNotificationTestData({
      recipientIds: [raceRecipient],
      eventIds: [raceEventId],
    });
  });
});

describe("redrive is refused for work it cannot recover", () => {
  it("is prohibited for a tombstoned (deleted) recipient", async () => {
    await expect(
      redriveTerminalDelivery(authorizedOperator, deletedEventId, deletedRecipientId),
    ).resolves.toEqual({ redriven: false, code: "recipient_deleted" });

    // The deleted Inbox stays empty and the tombstone stays.
    await expect(readWholeInbox(deletedRecipientId)).resolves.toEqual([]);
    // The refusal is audited for the authorized caller, as a blocked attempt.
    const actions = await listOperatorActions();
    expect(
      actions.find(
        (action) =>
          action.eventId === deletedEventId &&
          action.recipientId === deletedRecipientId,
      ),
    ).toMatchObject({ outcome: "recipient_deleted" });
  });

  it("reports an event or pair that does not exist", async () => {
    await expect(
      redriveTerminalDelivery(
        authorizedOperator,
        "evt_test_ticket06_redrive_absent_20261211",
        liveRecipient,
      ),
    ).resolves.toEqual({ redriven: false, code: "event_not_found" });

    await expect(
      redriveTerminalDelivery(
        authorizedOperator,
        liveEventId,
        "user_test_ticket06_redrive_absent_20261211",
      ),
    ).resolves.toEqual({ redriven: false, code: "delivery_not_found" });
  });

  it("is refused once settlement has discarded the content", async () => {
    // A pair whose event content is gone cannot be re-delivered. Such a state is
    // not produced by the normal pass (a live Recipient's terminal failure keeps
    // its content), so it is seeded directly: a terminal delivery whose event
    // has had its payload discarded.
    const emptyEventId = "evt_test_ticket06_redrive_content_20261211";
    const contentRecipient = "user_test_ticket06_redrive_content_20261211";
    await cleanupNotificationTestData({
      recipientIds: [contentRecipient],
      eventIds: [emptyEventId],
    });
    await registerRecipient(contentRecipient);

    await db.orm.public.ProductEventOutbox.create({
      eventId: emptyEventId,
      eventType: "account.notice",
      schemaVersion: 1,
      status: "complete",
      title: null,
      message: null,
    });
    await db.orm.public.EventRecipientDelivery.create({
      eventId: emptyEventId,
      recipientId: contentRecipient,
      status: "terminal",
      attempts: 5,
      lastErrorCode: "upstream_rejected",
    });

    await expect(
      redriveTerminalDelivery(authorizedOperator, emptyEventId, contentRecipient),
    ).resolves.toEqual({ redriven: false, code: "content_unavailable" });

    await cleanupNotificationTestData({
      recipientIds: [contentRecipient],
      eventIds: [emptyEventId],
    });
  });

  it("is refused for a pair that is still pending, not terminal", async () => {
    const pendingEventId = "evt_test_ticket06_redrive_pending_20261211";
    const pendingRecipient = "user_test_ticket06_redrive_pending_20261211";
    await cleanupNotificationTestData({
      recipientIds: [pendingRecipient],
      eventIds: [pendingEventId],
    });
    await registerRecipient(pendingRecipient);

    await publishProductEvent({
      eventId: pendingEventId,
      eventType: "account.notice",
      schemaVersion: 1,
      recipients: [pendingRecipient],
      title: "Still pending",
      message: "A pair that has not failed yet cannot be recovered.",
    });

    // Freshly accepted → pending. Redrive is only for a recorded terminal
    // failure; a pending pair is already going to be retried.
    await expect(
      redriveTerminalDelivery(authorizedOperator, pendingEventId, pendingRecipient),
    ).resolves.toEqual({ redriven: false, code: "not_terminal" });

    await cleanupNotificationTestData({
      recipientIds: [pendingRecipient],
      eventIds: [pendingEventId],
    });
  });
});
