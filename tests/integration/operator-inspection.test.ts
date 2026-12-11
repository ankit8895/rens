import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processNotificationDeliveries } from "../../src/notifications/delivery";
import { publishProductEvent } from "../../src/notifications/publish";
import {
  getEventDeliveryReport,
  getOperationalMetrics,
  listTerminalFailures,
} from "../../src/notifications/operations";
import { registerRecipient } from "../../src/notifications/recipient";
import { getEventContent } from "../../src/notifications/status";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const healthy = "user_test_ticket06_inspect_ok_20261211";
const failing = "user_test_ticket06_inspect_bad_20261211";
const eventId = "evt_test_ticket06_inspect_20261211";

const recipients = [healthy, failing];

const nextPoll = () => new Date(Date.now() + 60_000);

/** Metrics read before this suite seeds, so assertions can compare a delta. */
let beforeMetrics: Awaited<ReturnType<typeof getOperationalMetrics>>;

const strategy = async (claim: { recipientId: string }) =>
  claim.recipientId === failing
    ? ({ outcome: "terminal" as const, errorCode: "invalid_recipient" })
    : ({ outcome: "delivered" as const });

beforeAll(async () => {
  await cleanupNotificationTestData({ recipientIds: recipients, eventIds: [eventId] });
  // Baseline before this suite seeds anything, so the metrics assertion below
  // measures the seeded work's delta rather than rows other suites happen to
  // have left behind.
  beforeMetrics = await getOperationalMetrics();
  await registerRecipient(healthy);
  await registerRecipient(failing);
  await publishProductEvent({
    eventId,
    eventType: "workspace.member_added",
    schemaVersion: 1,
    recipients,
    title: "Inspectable failure",
    message: "Operators read its status without its content.",
  });
  await processNotificationDeliveries({ now: nextPoll, deliver: strategy });
});

afterAll(async () => {
  await cleanupNotificationTestData({ recipientIds: recipients, eventIds: [eventId] });
});

describe("operator inspection", () => {
  it("reports metrics that count the durable work", async () => {
    const metrics = await getOperationalMetrics();

    // One seeded event, one delivered delivery, one terminal delivery. Compare
    // the delta against the pre-seed baseline so a row another suite left in the
    // shared database cannot satisfy the assertion on the seeded work's behalf.
    expect(metrics.deliveries.delivered - beforeMetrics.deliveries.delivered).toBe(1);
    expect(metrics.deliveries.terminal - beforeMetrics.deliveries.terminal).toBe(1);
    expect(
      metrics.events.pending +
        metrics.events.complete -
        (beforeMetrics.events.pending + beforeMetrics.events.complete),
    ).toBe(1);
  });

  it("lists terminal failures with a sanitized error code and no content", async () => {
    const page = await listTerminalFailures({ limit: 200 });
    const failure = page.failures.find(
      (candidate) => candidate.eventId === eventId && candidate.recipientId === failing,
    );

    expect(failure).toMatchObject({
      eventType: "workspace.member_added",
      errorCode: "invalid_recipient",
      recipientDeleted: false,
    });
    // No notification text leaks through the operator read.
    expect(JSON.stringify(failure)).not.toContain("Inspectable failure");
    expect(JSON.stringify(page)).not.toContain("Operators read its status");
  });

  it("breaks one event down per Recipient without exposing content", async () => {
    const report = await getEventDeliveryReport(eventId);

    expect(report).toMatchObject({ eventType: "workspace.member_added" });
    expect(report?.recipients).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ recipientId: healthy, status: "delivered" }),
        expect.objectContaining({
          recipientId: failing,
          status: "terminal",
          errorCode: "invalid_recipient",
        }),
      ]),
    );
    expect(JSON.stringify(report)).not.toContain("Inspectable failure");
  });

  it("returns null for an event that does not exist", async () => {
    await expect(
      getEventDeliveryReport("evt_test_ticket06_inspect_absent_20261211"),
    ).resolves.toBeNull();
  });

  it("keeps the failure's content retained so it can still be redriven", async () => {
    // The live Recipient's terminal failure keeps the payload (ticket 06 read
    // seam) — proving inspection reads status, not a settlement that discarded
    // the very work it describes.
    await expect(getEventContent(eventId)).resolves.toEqual({
      title: "Inspectable failure",
      message: "Operators read its status without its content.",
    });
  });
});
