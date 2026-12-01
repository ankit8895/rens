import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processNotificationDeliveries } from "../../src/notifications/delivery";
import { getInboxForRecipient } from "../../src/notifications/inbox";
import { publishProductEvent } from "../../src/notifications/publish";
import { registerRecipient } from "../../src/notifications/recipient";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const firstRecipient = "user_test_ticket01_scope_a_20261125";
const secondRecipient = "user_test_ticket01_scope_b_20261125";
const eventId = "evt_test_ticket01_scope_20261125";

beforeAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [firstRecipient, secondRecipient],
    eventIds: [eventId],
  });
  await registerRecipient(firstRecipient);
  await registerRecipient(secondRecipient);
  await publishProductEvent({
    eventId,
    eventType: "workspace.member_added",
    schemaVersion: 1,
    recipients: [firstRecipient, secondRecipient],
    title: "A teammate joined",
    message: "A new teammate joined your workspace.",
  });
  await processNotificationDeliveries();
});

afterAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [firstRecipient, secondRecipient],
    eventIds: [eventId],
  });
});

describe("recipient Inbox isolation", () => {
  it("shows only notifications for the requested authenticated identity", async () => {
    const [firstInbox, secondInbox] = await Promise.all([
      getInboxForRecipient(firstRecipient),
      getInboxForRecipient(secondRecipient),
    ]);

    expect(firstInbox.map((notification) => notification.eventId)).toEqual([eventId]);
    expect(secondInbox.map((notification) => notification.eventId)).toEqual([eventId]);
    expect(firstInbox[0]).toMatchObject({ title: "A teammate joined" });
    expect(secondInbox[0]).toMatchObject({ title: "A teammate joined" });
  });
});
