import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { publishInboxChange } from "../../src/notifications/live/broker";
import { cleanupNotificationTestData } from "../helpers/cleanup";

const session = vi.hoisted(() => ({
  userId: null as string | null,
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => session),
}));

import { GET } from "../../app/inbox/stream/route";

const recipient = "user_test_ticket04_stream_20261205";
const otherRecipient = "user_test_ticket04_stream_other_20261205";

const openRoutes: Array<() => void> = [];

/**
 * Opens the stream and returns helpers to read events and close it. The
 * underlying stream is aborted on close so the route's cleanup path runs.
 */
async function openStream(): Promise<{
  response: Response;
  nextEvent: () => Promise<string>;
  close: () => void;
}> {
  const controller = new AbortController();
  const response = await GET(
    new Request("http://localhost/inbox/stream", {
      signal: controller.signal,
    }),
  );

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();

  // Reads until a complete event block has been seen. A closed stream yields
  // the partial buffer, which the caller's content assertion then rejects.
  const nextEvent = async (): Promise<string> => {
    let buffer = "";
    while (!buffer.includes("\n\n")) {
      const { value, done } = await reader.read();
      if (done) return buffer;
      buffer += decoder.decode(value, { stream: true });
    }
    return buffer;
  };

  const close = (): void => controller.abort();

  return { response, nextEvent, close };
}

beforeAll(async () => {
  await cleanupNotificationTestData({
    recipientIds: [recipient, otherRecipient],
  });
});

afterAll(async () => {
  for (const close of openRoutes) close();
  await cleanupNotificationTestData({
    recipientIds: [recipient, otherRecipient],
  });
});

describe("authenticated Inbox SSE stream", () => {
  it("rejects a signed-out caller instead of opening a stream", async () => {
    session.userId = null;

    const response = await GET(new Request("http://localhost/inbox/stream"));

    expect(response.status).toBe(401);
    expect(response.headers.get("content-type")).not.toContain(
      "text/event-stream",
    );
  });

  it("opens an event stream for a verified session", async () => {
    session.userId = recipient;
    const stream = await openStream();
    openRoutes.push(stream.close);
    try {
      expect(stream.response.status).toBe(200);
      expect(stream.response.headers.get("content-type")).toContain(
        "text/event-stream",
      );
      expect(stream.response.headers.get("cache-control")).toContain(
        "no-store",
      );
      // The connect handshake tells the client it is live.
      expect(await stream.nextEvent()).toContain("event: connected");
    } finally {
      stream.close();
    }
  });

  it("pushes an invalidation signal for the session's own Recipient", async () => {
    session.userId = recipient;
    const stream = await openStream();
    openRoutes.push(stream.close);
    try {
      // Consume the handshake first.
      await stream.nextEvent();

      await publishInboxChange(recipient, "notification");

      const event = await stream.nextEvent();
      expect(event).toContain("event: inbox-change");
      expect(event).toContain('"kind":"notification"');
    } finally {
      stream.close();
    }
  });

  it("does not push another Recipient's signal to this session", async () => {
    session.userId = recipient;
    const stream = await openStream();
    openRoutes.push(stream.close);
    try {
      await stream.nextEvent();

      await publishInboxChange(otherRecipient, "notification");

      // Then a signal for the right Recipient confirms ordering: any
      // misdelivered signal would arrive before it.
      await publishInboxChange(recipient, "read-state");
      const event = await stream.nextEvent();

      expect(event).toContain('"kind":"read-state"');
      expect(event).not.toContain('"kind":"notification"');
    } finally {
      stream.close();
    }
  });

  it("reaches sessions on two different instances from one publish", async () => {
    // Each GET opens its own broker and its own LISTEN connection, so two
    // streams stand in for two application instances.
    session.userId = recipient;
    const first = await openStream();
    const second = await openStream();
    openRoutes.push(first.close, second.close);
    try {
      await first.nextEvent();
      await second.nextEvent();

      await publishInboxChange(recipient, "notification");

      const [a, b] = await Promise.all([
        first.nextEvent(),
        second.nextEvent(),
      ]);
      expect(a).toContain('"kind":"notification"');
      expect(b).toContain('"kind":"notification"');
    } finally {
      first.close();
      second.close();
    }
  });
});
