import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isRecipientRegistered } from "../../src/notifications/recipient";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const session = vi.hoisted(() => ({
  userId: null as string | null,
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => session),
}));

import { POST } from "../../app/inbox/register/route";
import { deleteRecipient } from "../../src/notifications/recipient";

const user = "user_test_ticket05_session_route_20261210";
const deletedUser = "user_test_ticket05_session_route_deleted_20261210";

beforeEach(async () => {
  session.userId = null;
});

afterAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [user, deletedUser],
  });
});

describe("POST /inbox/register", () => {
  it("registers the verified session's user", async () => {
    await cleanupNotificationTestData({ recipientIds: [user] });
    session.userId = user;

    const response = await POST();

    expect(response.status).toBe(204);
    await expect(isRecipientRegistered(user)).resolves.toBe(true);
  });

  it("is idempotent when called again for the same session", async () => {
    session.userId = user;

    const first = await POST();
    const second = await POST();

    expect(first.status).toBe(204);
    expect(second.status).toBe(204);
    await expect(isRecipientRegistered(user)).resolves.toBe(true);
  });

  it("rejects an unauthenticated request without registering anyone", async () => {
    await cleanupNotificationTestData({ recipientIds: [user] });
    session.userId = null;

    const response = await POST();

    expect(response.status).toBe(401);
    await expect(isRecipientRegistered(user)).resolves.toBe(false);
  });

  it("does not resurrect a tombstoned identity", async () => {
    await cleanupNotificationTestData({ recipientIds: [deletedUser] });
    await deleteRecipient(deletedUser);
    session.userId = deletedUser;

    const response = await POST();

    // The sync succeeds idempotently but the tombstone keeps the identity out
    // of the registry, so a stale session cannot recreate the Inbox.
    expect(response.status).toBe(204);
    await expect(isRecipientRegistered(deletedUser)).resolves.toBe(false);
  });
});
