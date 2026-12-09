import { auth } from "@clerk/nextjs/server";
import {
  createInboxSignalBroker,
  type InboxChangeSignal,
} from "@/src/notifications/live/broker";

/**
 * One-way live Inbox updates for the verified session's Recipient.
 *
 * The stream carries only invalidation signals: on each one the client
 * refetches the authoritative Inbox and unread count. Delivery is best-effort
 * and never replayed — a client that missed a signal recovers from the durable
 * Inbox on its next refresh or reconnect.
 *
 * This handler runs on the default Node.js runtime, which the pg-backed
 * broker requires; Cache Components does not support a `runtime` export, so
 * none is declared.
 */

/** Comment frame sent periodically so a dead connection is noticed. */
const HEARTBEAT_INTERVAL_MS = 25_000;

function encodeEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Wraps a stream body in the SSE response. `run` writes events and returns the
 * teardown that releases whatever it opened; it may also call `close` to end
 * the stream early (the browser then reconnects). The teardown runs exactly
 * once, whether the client cancels the stream, the controller fails to enqueue,
 * or `run` asks to close.
 */
function streamResponse(
  run: (send: (chunk: string) => void, close: () => void) => () => void,
): Response {
  const encoder = new TextEncoder();
  // Assigned when the stream starts; `cancel` can fire before then.
  let closeStream: () => void = () => {};

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      // Assigned once `run` returns; a failure during `run` may already close.
      let teardown: () => void = () => {};

      const finish = () => {
        if (closed) return;
        closed = true;
        teardown();
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      };

      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          // A failed enqueue means the client is gone.
          finish();
        }
      };

      closeStream = finish;
      teardown = run(send, finish);

      // `run` may already have closed (for example the request was aborted);
      // its teardown still has to release anything it opened.
      if (closed) teardown();
    },
    cancel() {
      closeStream();
    },
  });

  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  const { userId } = await auth();

  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const broker = createInboxSignalBroker();

  return streamResponse((send, close) => {
    let stopped = false;

    const unsubscribe = broker.subscribe(userId, (signal: InboxChangeSignal) => {
      send(encodeEvent("inbox-change", signal));
    });

    const heartbeat = setInterval(() => {
      send(`: heartbeat\n\n`);
    }, HEARTBEAT_INTERVAL_MS);

    const teardown = () => {
      if (stopped) return;
      stopped = true;
      unsubscribe();
      clearInterval(heartbeat);
      void broker.close();
    };

    // A lost LISTEN connection can no longer deliver signals, and the heartbeat
    // would otherwise keep this stream alive while it went silently dead.
    // Ending the stream is the recovery path: EventSource reconnects on its
    // own, and the fresh request builds a fresh broker.
    broker.onDisconnect(close);

    // A client that goes away aborts the request; `cancel` may also run. Both
    // lead to `close`, which releases the broker and ends the body once.
    request.signal.addEventListener("abort", close);

    // If the request was already aborted (client went away between the auth
    // check and here), close immediately rather than leaving the body open.
    if (request.signal.aborted) {
      close();
    }

    void broker.start().then(
      () => {
        // The connect frame flushes headers and signals the client is live, so
        // it can reconcile immediately rather than waiting for a first change.
        send(encodeEvent("connected", { recipientId: userId }));
      },
      () => {
        // No live channel. End the stream rather than leaving it open and
        // silent, so the browser retries and can land on a healthy instance;
        // until then, the client's connect-time and periodic refresh keep its
        // view correct.
        send(`: live updates unavailable\n\n`);
        close();
      },
    );

    return teardown;
  });
}
