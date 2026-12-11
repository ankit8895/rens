import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { getEventDeliveryState } from "../../src/notifications/status";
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

  it("makes room at exactly now + retryAfterMs", async () => {
    // The window is inclusive at windowStart, so retryAfterMs must point one
    // millisecond past it. A retry at exactly the advertised instant has to
    // fit; otherwise the contract of `retryAfterMs` is off by one and a caller
    // that honours it is deferred again.
    //
    // A fixed base clock, not `Date.now()`: the boundary is a single
    // millisecond, so a wall clock read between the publishes would make the
    // verdict depend on how long the test took.
    const clockBase = Date.now();
    const clock = (ms: number) => () => new Date(clockBase + ms);

    const anchorId = `${eventPrefix}_retry_anchor`;
    const deferredId = `${eventPrefix}_retry_at`;
    const retryId = `${eventPrefix}_retry_fit`;

    // Start from an empty window so this test does not depend on what the
    // earlier cases accepted (the budget is global, not per-event).
    await cleanupNotificationTestData({ eventIdPrefixes: [eventPrefix] });

    await expect(
      publishProductEvent(
        { ...base, eventId: anchorId },
        { volume: limits, now: clock(0) },
      ),
    ).resolves.toEqual({ accepted: true, eventId: anchorId });

    const deferred = await publishProductEvent(
      { ...base, eventId: deferredId },
      { volume: limits, now: clock(1_000) },
    );
    expect(deferred).toMatchObject({ accepted: false, code: "volume_exceeded" });
    const retryAfterMs =
      deferred.accepted === false && "retryAfterMs" in deferred
        ? deferred.retryAfterMs
        : 0;
    expect(retryAfterMs).toBeGreaterThan(0);

    await expect(
      publishProductEvent(
        { ...base, eventId: retryId },
        { volume: limits, now: clock(1_000 + retryAfterMs) },
      ),
    ).resolves.toEqual({ accepted: true, eventId: retryId });
  });
});

describe("shipped volume defaults", () => {
  it("accepts ordinary work with no volume env and no override", async () => {
    // The shipped default itself: this path sets no env var and passes no
    // override, so it exercises DEFAULT_VOLUME_LIMITS through `volumeLimits()`.
    // A default that regressed to zero (or a broken default read) would defer
    // this publish, so the assertion can fail on behaviour, not just on the
    // constant's text.
    const eventId = `${eventPrefix}_default_first`;
    const savedBudget = process.env["NOTIFICATIONS_MAX_DELIVERIES_PER_WINDOW"];
    const savedWindow = process.env["NOTIFICATIONS_VOLUME_WINDOW_MS"];
    delete process.env["NOTIFICATIONS_MAX_DELIVERIES_PER_WINDOW"];
    delete process.env["NOTIFICATIONS_VOLUME_WINDOW_MS"];
    try {
      await cleanupNotificationTestData({ eventIdPrefixes: [eventPrefix] });
      await expect(
        publishProductEvent({ ...base, eventId }, { now: at(0) }),
      ).resolves.toEqual({ accepted: true, eventId });
    } finally {
      if (savedBudget !== undefined) {
        process.env["NOTIFICATIONS_MAX_DELIVERIES_PER_WINDOW"] = savedBudget;
      }
      if (savedWindow !== undefined) {
        process.env["NOTIFICATIONS_VOLUME_WINDOW_MS"] = savedWindow;
      }
      // Remove only this test's event; the shared Recipient stays registered for
      // the tests that follow (the suite's afterAll removes it).
      await cleanupNotificationTestData({ eventIds: [eventId] });
    }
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
