import { createHmac } from "node:crypto";
import type { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  isRecipientDeleted,
  isRecipientRegistered,
} from "../../src/notifications/recipient";
import { cleanupNotificationTestData } from "../helpers/cleanup";

/*
 * The signing secret is a `whsec_`-prefixed base64 key, the shape Clerk and
 * Standard Webhooks use. The helper below signs a body the way the sender does
 * (HMAC-SHA256 over `<id>.<timestamp>.<body>`), independently of the route's
 * own verification library, so a passing check proves the route validated a
 * real signature rather than trusting its caller.
 */
const SIGNING_SECRET = `whsec_${Buffer.from(
  "ticket05-webhook-test-signing-secret",
).toString("base64")}`;

const created = "user_test_ticket05_route_created_20261209";
const deleted = "user_test_ticket05_route_deleted_20261209";
const duplicate = "user_test_ticket05_route_duplicate_20261209";

const recipients = [created, deleted, duplicate];

function signedRequest(
  payload: unknown,
  { secret = SIGNING_SECRET }: { secret?: string } = {},
): Request {
  const body = JSON.stringify(payload);
  const id = `msg_test_ticket05_${Math.random().toString(36).slice(2)}`;
  const timestamp = Math.floor(Date.now() / 1000).toString();

  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const signature = `v1,${createHmac("sha256", key)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64")}`;

  return new Request("http://localhost/api/webhooks", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "svix-id": id,
      "svix-timestamp": timestamp,
      "svix-signature": signature,
    },
    body,
  });
}

const originalSecret = process.env["CLERK_WEBHOOK_SIGNING_SECRET"];

beforeAll(async () => {
  process.env["CLERK_WEBHOOK_SIGNING_SECRET"] = SIGNING_SECRET;
  await cleanupNotificationTestData({ recipientIds: recipients });
});

afterAll(async () => {
  if (originalSecret === undefined) {
    delete process.env["CLERK_WEBHOOK_SIGNING_SECRET"];
  } else {
    process.env["CLERK_WEBHOOK_SIGNING_SECRET"] = originalSecret;
  }
  await cleanupNotificationTestData({ recipientIds: recipients });
});

async function post(request: Request): Promise<Response> {
  const { POST } = await import("../../app/api/webhooks/route");
  // The route types its parameter as `NextRequest`; a Web `Request` carries the
  // headers and body verification reads, so the cast is the whole difference.
  return POST(request as NextRequest);
}

describe("Clerk lifecycle webhook route", () => {
  it("registers a user on a verified user.created event", async () => {
    const response = await post(
      signedRequest({ type: "user.created", data: { id: created } }),
    );

    expect(response.status).toBe(200);
    await expect(isRecipientRegistered(created)).resolves.toBe(true);
  });

  it("acknowledges a duplicate delivery without double-applying it", async () => {
    const payload = { type: "user.created", data: { id: duplicate } };

    await expect((await post(signedRequest(payload))).status).toBe(200);
    await expect((await post(signedRequest(payload))).status).toBe(200);

    await expect(isRecipientRegistered(duplicate)).resolves.toBe(true);
  });

  it("deletes a user on a verified user.deleted event", async () => {
    await post(signedRequest({ type: "user.created", data: { id: deleted } }));

    const response = await post(
      signedRequest({ type: "user.deleted", data: { id: deleted } }),
    );

    expect(response.status).toBe(200);
    await expect(isRecipientDeleted(deleted)).resolves.toBe(true);
    await expect(isRecipientRegistered(deleted)).resolves.toBe(false);
  });

  it("rejects a request whose signature does not verify", async () => {
    const response = await post(
      signedRequest(
        { type: "user.created", data: { id: created } },
        {
          secret: `whsec_${Buffer.from("not-the-real-secret").toString("base64")}`,
        },
      ),
    );

    expect(response.status).toBe(400);
  });

  it("rejects an unsigned request", async () => {
    const response = await post(
      new Request("http://localhost/api/webhooks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "user.created", data: { id: created } }),
      }),
    );

    expect(response.status).toBe(400);
  });

  it("acknowledges unrelated events without changing any Recipient", async () => {
    const response = await post(
      signedRequest({
        type: "session.created",
        data: { id: "sess_test_ticket05_route_20261209" },
      }),
    );

    expect(response.status).toBe(200);
    await expect(isRecipientRegistered("sess_test_ticket05_route_20261209"))
      .resolves.toBe(false);
  });
});
