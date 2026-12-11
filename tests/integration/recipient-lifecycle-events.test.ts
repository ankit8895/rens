import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyClerkLifecycleEvent } from "../../src/notifications/lifecycle";
import {
  isRecipientDeleted,
  isRecipientRegistered,
} from "../../src/notifications/recipient";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const createdTwice = "user_test_ticket05_hook_duplicate_20261209";
const deletedThenCreated = "user_test_ticket05_hook_order_20261209";
const deletedTwice = "user_test_ticket05_hook_delete_20261209";
const updated = "user_test_ticket05_hook_update_20261209";

const recipients = [
  createdTwice,
  deletedThenCreated,
  deletedTwice,
  updated,
];

beforeAll(async () => {
  await cleanupNotificationTestData({ recipientIds: recipients });
});

afterAll(async () => {
  await cleanupNotificationTestData({ recipientIds: recipients });
});

describe("Clerk lifecycle dispatch", () => {
  it("registers a user idempotently across duplicate creation events", async () => {
    const created = { type: "user.created", data: { id: createdTwice } };

    await applyClerkLifecycleEvent(created);
    await applyClerkLifecycleEvent(created);

    await expect(isRecipientRegistered(createdTwice)).resolves.toBe(true);
  });

  it("keeps a deleted user deleted when a creation event arrives late", async () => {
    await applyClerkLifecycleEvent({
      type: "user.deleted",
      data: { id: deletedThenCreated },
    });

    // The out-of-order creation must not resurrect the Inbox.
    await applyClerkLifecycleEvent({
      type: "user.created",
      data: { id: deletedThenCreated },
    });

    await expect(isRecipientDeleted(deletedThenCreated)).resolves.toBe(true);
    await expect(isRecipientRegistered(deletedThenCreated)).resolves.toBe(false);
  });

  it("treats duplicate deletion events as safe retries", async () => {
    const deleted = { type: "user.deleted", data: { id: deletedTwice } };

    await applyClerkLifecycleEvent(deleted);
    await applyClerkLifecycleEvent(deleted);

    await expect(isRecipientDeleted(deletedTwice)).resolves.toBe(true);
    await expect(isRecipientRegistered(deletedTwice)).resolves.toBe(false);
  });

  it("registers on an update without duplicating the Recipient", async () => {
    await applyClerkLifecycleEvent({
      type: "user.updated",
      data: { id: updated },
    });
    await applyClerkLifecycleEvent({
      type: "user.updated",
      data: { id: updated },
    });

    await expect(isRecipientRegistered(updated)).resolves.toBe(true);
  });

  it("ignores unrelated lifecycle events and payloads without an id", async () => {
    const unrelatedId = "sess_test_ticket05_20261209";
    await cleanupNotificationTestData({ recipientIds: [unrelatedId] });

    await applyClerkLifecycleEvent({
      type: "session.created",
      data: { id: unrelatedId },
    });
    await applyClerkLifecycleEvent({ type: "user.created", data: {} });

    // The assertion is the absence of a Recipient, not just that the call
    // resolved: a regression that registered the unrelated identity — or an
    // empty-string one from the id-less payload — must fail here.
    await expect(isRecipientRegistered(unrelatedId)).resolves.toBe(false);
    await expect(isRecipientRegistered("")).resolves.toBe(false);
  });
});
