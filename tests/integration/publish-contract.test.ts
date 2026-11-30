import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { digestKeys, envelopeDigestFor, canonicalEnvelope } from "../../src/notifications/digest";
import { notificationLimits } from "../../src/notifications/event";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { db } from "../../src/prisma/db";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const recipient = "user_test_ticket02_conflict_20261130";
const eventId = "evt_test_ticket02_conflict_20261130";
const base = {
  eventId,
  eventType: "workspace.member_added",
  schemaVersion: 1 as const,
  recipients: [recipient],
  title: "Original content",
  message: "The originally accepted message.",
};

beforeAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [recipient],
    eventIds: [eventId],
  });
  await registerRecipient(recipient);
});

afterAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [recipient],
    eventIds: [eventId],
  });
});

describe("conflicting event-ID reuse", () => {
  it("rejects reuse with changed content and leaves the accepted event untouched", async () => {
    await expect(publishProductEvent(base)).resolves.toEqual({
      accepted: true,
      eventId,
    });

    await expect(
      publishProductEvent({ ...base, title: "Changed title" }),
    ).resolves.toEqual({ accepted: false, code: "conflicting_event" });
    await expect(
      publishProductEvent({ ...base, destination: "/elsewhere" }),
    ).resolves.toEqual({ accepted: false, code: "conflicting_event" });
    await expect(
      publishProductEvent({ ...base, recipients: ["someone-else"] }),
    ).resolves.toEqual({ accepted: false, code: "conflicting_event" });

    const stored = await db.orm.public.ProductEventOutbox
      .select("title", "message")
      .where({ eventId })
      .first();
    expect(stored).toMatchObject({
      title: "Original content",
      message: "The originally accepted message.",
    });
  });
});

describe("pre-acceptance validation and limits", () => {
  it("rejects duplicate and empty recipients before acceptance", async () => {
    await expect(
      publishProductEvent({ ...base, eventId: "evt_dup", recipients: [recipient, recipient] }),
    ).resolves.toEqual({ accepted: false, code: "invalid_event" });
    await expect(
      publishProductEvent({ ...base, eventId: "evt_empty", recipients: [] }),
    ).resolves.toEqual({ accepted: false, code: "invalid_event" });
  });

  it("rejects recipient counts above the configured maximum", async () => {
    const limits = notificationLimits();
    const crowd = Array.from(
      { length: limits.maxRecipients + 1 },
      (_, index) => `user_crowd_${index}`,
    );

    await expect(
      publishProductEvent({ ...base, eventId: "evt_crowd", recipients: crowd }),
    ).resolves.toEqual({ accepted: false, code: "too_many_recipients" });
  });

  it("rejects title and message content above the configured size limits", async () => {
    const limits = notificationLimits();

    await expect(
      publishProductEvent({
        ...base,
        eventId: "evt_long_title",
        title: "x".repeat(limits.maxTitleLength + 1),
      }),
    ).resolves.toEqual({ accepted: false, code: "content_too_large" });
    await expect(
      publishProductEvent({
        ...base,
        eventId: "evt_long_message",
        message: "x".repeat(limits.maxMessageLength + 1),
      }),
    ).resolves.toEqual({ accepted: false, code: "content_too_large" });
  });
});

describe("event-level deduplication record", () => {
  it("retains only a keyed digest, not recipients or content", async () => {
    const key = digestKeys().at(-1)!;
    const expectedDigest = envelopeDigestFor(base, key);

    const record = await db.orm.public.ProductEventOutbox
      .select("envelopeDigest", "digestKeyVersion")
      .where({ eventId })
      .first();

    expect(record?.envelopeDigest).toBe(expectedDigest);
    expect(record?.digestKeyVersion).toBe(key.version);

    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain(recipient);
    expect(serialized).not.toContain("Original content");
    expect(serialized).not.toContain(canonicalEnvelope(base));
  });

  it("recomputes the same digest for a retry with reordered recipients", () => {
    const first = "user_order_a";
    const second = "user_order_b";
    const event = { ...base, recipients: [first, second] };
    const reordered = { ...base, recipients: [second, first] };
    const key = digestKeys().at(-1)!;

    expect(envelopeDigestFor(event, key)).toBe(envelopeDigestFor(reordered, key));
  });
});
