import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { getEventDeliveryState } from "../../src/notifications/status";
import { DEFAULT_VOLUME_LIMITS } from "../../src/notifications/volume";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const recipient = "user_test_ticket06_volume_20261211";
const eventPrefix = "evt_test_ticket06_volume_20261211";

/**
 * A tiny, pinned window so the acceptance limit is exercised deterministically.
 * A budget of one delivery per window means a single-recipient event fits and a
 * different single-recipient event does not, while the shipped default is
 * asserted separately so it stays explicit.
 */
const limits = { maxDeliveriesPerWindow: 1, windowMs: 60_000 };

const firstEventId = `${eventPrefix}_first`;
const overflowEventId = `${eventPrefix}_overflow`;
const laterEventId = `${eventPrefix}_later`;
const retryEventId = `${eventPrefix}_retry`;

const base = {
  eventType: "workspace.member_added",
  schemaVersion: 1 as const,
  recipients: [recipient],
  title: "Volume limit",
  message: "A deferral must not accept or discard any work.",
};

const at = (msFromNow: number) => () => new Date(Date.now() + msFromNow);

beforeAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [recipient],
    eventIdPrefixes: [eventPrefix],
  });
  await registerRecipient(recipient);
});

afterAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [recipient],
    eventIdPrefixes: [eventPrefix],
  });
});

describe("pre-acceptance volume limits", () => {
  it("accepts a request within the window and defers one that would overflow it", async () => {
    await expect(
      publishProductEvent({ ...base, eventId: firstEventId }, { volume: limits }),
    ).resolves.toEqual({ accepted: true, eventId: firstEventId });

    // A different event would add a second delivery inside a budget of one.
    const deferred = await publishProductEvent(
      { ...base, eventId: overflowEventId },
      { volume: limits },
    );

    expect(deferred).toMatchObject({
      accepted: false,
      code: "volume_exceeded",
    });
    expect(
      deferred.accepted === false && "retryAfterMs" in deferred
        ? deferred.retryAfterMs
        : 0,
    ).toBeGreaterThan(0);

    // The deferred request left no durable work: its event does not exist.
    await expect(getEventDeliveryState(overflowEventId)).resolves.toBeNull();
    // The accepted request is untouched and still awaiting its notification.
    await expect(getEventDeliveryState(firstEventId)).resolves.toMatchObject({
      status: "pending",
      pending: 1,
    });
  });

  it("is not fooled by an exact retry of an already accepted event", async () => {
    // An identical retry over the limit is still a no-op, not a deferral: it
    // adds no deliveries, so it is reconciled by identity before the check.
    await expect(
      publishProductEvent({ ...base, eventId: firstEventId }, { volume: limits }),
    ).resolves.toEqual({ accepted: true, eventId: firstEventId });
    await expect(getEventDeliveryState(firstEventId)).resolves.toMatchObject({
      pending: 1,
    });
  });

  it("accepts again once the earlier deliveries age out of the window", async () => {
    await expect(
      publishProductEvent(
        { ...base, eventId: laterEventId },
        { volume: limits, now: at(limits.windowMs + 1) },
      ),
    ).resolves.toEqual({ accepted: true, eventId: laterEventId });
  });

  it("reports how long until room is available", async () => {
    // Inside the window, the first event's delivery still counts; nothing in
    // the future (the `later` event) is counted as already accepted.
    const deferred = await publishProductEvent(
      { ...base, eventId: retryEventId },
      { volume: limits, now: at(1_000) },
    );

    expect(deferred).toMatchObject({ accepted: false, code: "volume_exceeded" });
    if (deferred.accepted === false && "retryAfterMs" in deferred) {
      // One delivery must age out; that is within one window from now.
      expect(deferred.retryAfterMs).toBeGreaterThan(0);
      expect(deferred.retryAfterMs).toBeLessThanOrEqual(limits.windowMs);
    }
    await expect(getEventDeliveryState(retryEventId)).resolves.toBeNull();
  });
});

describe("shipped volume defaults", () => {
  it("configures a finite default budget rather than rejecting or accepting without bound", () => {
    expect(DEFAULT_VOLUME_LIMITS.maxDeliveriesPerWindow).toBeGreaterThan(0);
    expect(DEFAULT_VOLUME_LIMITS.windowMs).toBeGreaterThan(0);
  });

  it("applies the configured limits when no explicit limit is passed", async () => {
    // Regression guard for the default read: every other case pins `volume`, so
    // this is the only one that exercises `volumeLimits()` reading the
    // environment. With the shipped path, a budget set to one delivery and a
    // single accepted delivery makes the next event defer.
    const eventId = `${eventPrefix}_env_first`;
    const secondEventId = `${eventPrefix}_env_second`;

    const savedBudget = process.env["NOTIFICATIONS_MAX_DELIVERIES_PER_WINDOW"];
    const savedWindow = process.env["NOTIFICATIONS_VOLUME_WINDOW_MS"];
    process.env["NOTIFICATIONS_MAX_DELIVERIES_PER_WINDOW"] = "1";
    process.env["NOTIFICATIONS_VOLUME_WINDOW_MS"] = "60000";
    try {
      // Start from an empty window: the earlier cases left accepted deliveries
      // that would otherwise count against this one-delivery budget.
      await cleanupNotificationTestData({ eventIdPrefixes: [eventPrefix] });

      await expect(
        publishProductEvent({ ...base, eventId }, { now: at(0) }),
      ).resolves.toEqual({ accepted: true, eventId });

      await expect(
        publishProductEvent({ ...base, eventId: secondEventId }, { now: at(1) }),
      ).resolves.toMatchObject({ accepted: false, code: "volume_exceeded" });
    } finally {
      if (savedBudget === undefined) {
        delete process.env["NOTIFICATIONS_MAX_DELIVERIES_PER_WINDOW"];
      } else {
        process.env["NOTIFICATIONS_MAX_DELIVERIES_PER_WINDOW"] = savedBudget;
      }
      if (savedWindow === undefined) {
        delete process.env["NOTIFICATIONS_VOLUME_WINDOW_MS"];
      } else {
        process.env["NOTIFICATIONS_VOLUME_WINDOW_MS"] = savedWindow;
      }
      await cleanupNotificationTestData({
        recipientIds: [recipient],
        eventIds: [eventId, secondEventId],
      });
    }
  });
});
