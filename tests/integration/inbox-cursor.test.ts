import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getInbox } from "../../src/notifications/inbox";
import { cleanupNotificationTestData } from "../helpers/cleanup";
import { seedNotifications } from "../helpers/seed";

const recipient = "user_test_ticket03_cursor_20261202";
const eventIdPrefix = "evt_test_ticket03_cursor_20261202";

/** Builds a cursor the way `encodeCursor` would, from arbitrary parts. */
function cursorFor(createdAt: string, id: string): string {
  return Buffer.from(`${createdAt}|${id}`, "utf8").toString("base64url");
}

beforeAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix],
    recipientIds: [recipient],
  });
  await seedNotifications({
    recipientId: recipient,
    count: 3,
    eventIdPrefix,
    createdAt: new Date("2026-12-02T08:00:00.000Z"),
  });
});

afterAll(async () => {
  await cleanupNotificationTestData({
    eventIdPrefixes: [eventIdPrefix],
    recipientIds: [recipient],
  });
});

// The Inbox is reachable from a user-editable URL, so a cursor that is
// well-formed but cannot name a real row must fall back to the top rather than
// error. `decodeCursor` is documented to return `null` for invalid input.
describe("malformed but decodable cursors start from the top", () => {
  it("ignores an ID that overflows the int4 column", async () => {
    const top = await getInbox(recipient, {});
    const overflow = cursorFor("2026-12-02T08:00:00.000Z", "5000000000");

    await expect(getInbox(recipient, { cursor: overflow })).resolves.toEqual(
      top,
    );
  });

  it("ignores an ID beyond the safe-integer range", async () => {
    const top = await getInbox(recipient, {});
    const huge = cursorFor("2026-12-02T08:00:00.000Z", "99999999999999999999");

    await expect(getInbox(recipient, { cursor: huge })).resolves.toEqual(top);
  });

  it("ignores a cursor that is not even base64 of the expected shape", async () => {
    const top = await getInbox(recipient, {});

    await expect(
      getInbox(recipient, { cursor: "not-a-cursor" }),
    ).resolves.toEqual(top);
  });
});
