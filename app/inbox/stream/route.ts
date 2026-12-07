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

function streamResponse(
  run: (send: (chunk: string) => void, signal: AbortSignal) => void,
): Response {
  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };

      const abortSignal = new AbortController();
      cleanup = () => {
        if (closed) return;
        closed = true;
        abortSignal.abort();
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      };

      run(send, abortSignal.signal);
    },
    cancel() {
      cleanup?.();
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

  return streamResponse((send, brokerAbort) => {
    let closed = false;

    const unsubscribe = broker.subscribe(userId, (signal: InboxChangeSignal) => {
      send(encodeEvent("inbox-change", signal));
    });

    const heartbeat = setInterval(() => {
      send(`: heartbeat\n\n`);
    }, HEARTBEAT_INTERVAL_MS);

    const teardown = () => {
      if (closed) return;
      closed = true;
      unsubscribe();
      clearInterval(heartbeat);
      void broker.close();
    };

    // `brokerAbort` fires when the stream is cancelled by the caller.
    brokerAbort.addEventListener("abort", teardown);
    request.signal.addEventListener("abort", teardown);

    // If the request was already aborted (client went away between the auth
    // check and here), do not leave a connection open.
    if (request.signal.aborted) {
      teardown();
      return;
    }

    void broker.start().then(
      () => {
        // The connect frame flushes headers and signals the client is live, so
        // it can reconcile immediately rather than waiting for a first change.
        send(encodeEvent("connected", { recipientId: userId }));
      },
      () => {
        // A failed broker leaves the stream open but silent; the client's
        // connect-time and periodic refresh still keep its view correct.
        send(`: live updates unavailable\n\n`);
      },
    );
  });
}
